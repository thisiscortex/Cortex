import { InstalledAppError } from '../errors';
import { inspectInstalledAppSource } from '../service';
import { readInstalledApp, saveInstalledApp } from '../store';
import { createNativeSourceManifest } from './project-source';
import { prepareNativeWorkspace, readNativeWorkspaceStatus } from './workspace';
import type { LocalRuntimeKind } from './types';
import { installElectronDependencies, readElectronDependencyStatus } from './dependencies';
import { installTauriDependencies, readTauriDependencyStatus, tauriLockHash } from './tauri-dependencies';
import { acceptElectronDevRun, electronDevLaunchPlan, prepareElectronAdapterRuntime, readElectronAdapterRuntimeStatus } from './adapter-runtime';
import { acceptTauriDevRun, readTauriAdapterRuntimeStatus, tauriDevLaunchPlan } from './tauri-runtime';
import {
  completeTauriLocalArtifactBuild,
  completeTauriNativeInstall,
  prepareTauriLocalArtifactBuild,
  prepareTauriNativeInstall,
  readTauriLocalArtifactStatus,
} from './tauri-artifact';
import {
  completeElectronLocalArtifactBuild,
  completeElectronNativeInstall,
  prepareElectronLocalArtifactBuild,
  prepareElectronNativeInstall,
  readElectronLocalArtifactStatus,
} from './artifact';

function sourceForApp(id: string, requiredRuntime?: LocalRuntimeKind) {
  const app = readInstalledApp(id);
  if (!app) throw new InstalledAppError('That installed app was not found.', 'installed_app_not_found', 404);
  const inspected = inspectInstalledAppSource(app.source);
  const runtime = inspected.runtimeDecision.targetRuntime;
  if ((runtime !== 'electron' && runtime !== 'tauri') || !inspected.nativeSource || (requiredRuntime && runtime !== requiredRuntime)) {
    throw new InstalledAppError(`This app is not a${requiredRuntime === 'electron' ? 'n Electron' : requiredRuntime === 'tauri' ? ' Tauri' : ' native'} source project.`, 'installed_app_native_runtime_unavailable', 409);
  }
  if (!inspected.nativeSource.buildEligible) throw new InstalledAppError('Native source preflight is blocked.', 'installed_app_native_preflight_blocked', 409);
  const source = createNativeSourceManifest(inspected.project, runtime);
  if (source.sourceHash !== inspected.nativeSource.sourceHash) throw new InstalledAppError('Native source changed during preflight.', 'installed_app_native_source_changed', 409);
  return { app, inspected, source };
}

export function inspectInstalledAppRuntime(id: string) {
  const { inspected, source } = sourceForApp(id);
  return { preflight: inspected.nativeSource, preparation: readNativeWorkspaceStatus(id, source) };
}

export function prepareInstalledAppRuntime(id: string, input: { sourceHash?: unknown; adapterId?: unknown; adapterVersion?: unknown; nativeTrustConfirmed?: unknown }) {
  if (input.nativeTrustConfirmed !== true) throw new InstalledAppError('Native trust confirmation is required.', 'installed_app_native_trust_required', 409);
  const { inspected, source } = sourceForApp(id);
  if (input.sourceHash !== source.sourceHash || input.adapterId !== source.adapterId || input.adapterVersion !== source.adapterVersion) {
    throw new InstalledAppError('Native source changed before native trust.', 'installed_app_native_source_changed', 409);
  }
  const prepared = prepareNativeWorkspace(id, source);
  return { preflight: inspected.nativeSource, preparation: prepared.status, reused: prepared.reused };
}

export function inspectInstalledAppDependencies(id: string) {
  const { inspected, source } = sourceForApp(id);
  const preparation = readNativeWorkspaceStatus(id, source);
  if (!preparation.prepared || !preparation.trusted || preparation.stale) {
    throw new InstalledAppError('Exact native source workspace is not trusted.', 'installed_app_native_trust_required', 409);
  }
  const dependencies = source.runtime === 'tauri' ? readTauriDependencyStatus(id, source) : readElectronDependencyStatus(id, source);
  return { preflight: inspected.nativeSource, preparation, dependencies };
}

export async function prepareInstalledAppDependencies(id: string, input: {
  sourceHash?: unknown;
  lockHash?: unknown;
  adapterId?: unknown;
  adapterVersion?: unknown;
  dependencyInstallConfirmed?: unknown;
}) {
  if (input.dependencyInstallConfirmed !== true) throw new InstalledAppError('Dependency install confirmation is required.', 'installed_app_dependency_confirmation_required', 409);
  const { inspected, source } = sourceForApp(id);
  const expectedLock = source.runtime === 'tauri' ? tauriLockHash(source) : source.files.find((file) => file.path === 'bun.lock')?.sha256;
  if (input.sourceHash !== source.sourceHash || input.lockHash !== expectedLock
    || input.adapterId !== source.adapterId || input.adapterVersion !== source.adapterVersion) {
    throw new InstalledAppError('Native source or lockfile changed before dependency install.', 'installed_app_native_source_changed', 409);
  }
  const dependencies = source.runtime === 'tauri'
    ? await installTauriDependencies(id, source)
    : await installElectronDependencies(id, source);
  return { preflight: inspected.nativeSource, preparation: readNativeWorkspaceStatus(id, source), dependencies };
}

export function inspectInstalledAppDevRuntime(id: string) {
  const { inspected, source } = sourceForApp(id);
  const preparation = readNativeWorkspaceStatus(id, source);
  if (!preparation.prepared || !preparation.trusted || preparation.stale) {
    throw new InstalledAppError('Exact native source workspace is not trusted.', 'installed_app_native_trust_required', 409);
  }
  const dependencies = source.runtime === 'tauri' ? readTauriDependencyStatus(id, source) : readElectronDependencyStatus(id, source);
  if (!dependencies.ready) throw new InstalledAppError('Frozen native dependencies are not ready.', 'installed_app_dependency_prepare_required', 409);
  return {
    preflight: inspected.nativeSource, preparation, dependencies,
    adapterRuntime: source.runtime === 'tauri' ? readTauriAdapterRuntimeStatus(id, source) : readElectronAdapterRuntimeStatus(id, source),
  };
}

export async function prepareInstalledAppDevRuntime(id: string, input: {
  sourceHash?: unknown;
  lockHash?: unknown;
  adapterId?: unknown;
  adapterVersion?: unknown;
  nativeRunConfirmed?: unknown;
  reuseConsent?: unknown;
}) {
  const { inspected, source } = sourceForApp(id);
  const dependencies = source.runtime === 'tauri' ? readTauriDependencyStatus(id, source) : readElectronDependencyStatus(id, source);
  if (!dependencies.ready || input.sourceHash !== source.sourceHash || input.lockHash !== dependencies.lockHash
    || input.adapterId !== source.adapterId || input.adapterVersion !== source.adapterVersion) {
    throw new InstalledAppError('Native source, lockfile or adapter changed before native run.', 'installed_app_native_source_changed', 409);
  }
  let adapterRuntime = source.runtime === 'tauri' ? readTauriAdapterRuntimeStatus(id, source) : readElectronAdapterRuntimeStatus(id, source);
  if (source.runtime === 'tauri' && !adapterRuntime.ready) {
    throw new InstalledAppError('Build the verified local Tauri app before starting it.', 'installed_app_local_artifact_required', 409);
  }
  if (!adapterRuntime.consented && (input.nativeRunConfirmed !== true || input.reuseConsent === true)) {
    throw new InstalledAppError('Explicit native-run consent is required.', 'installed_app_native_run_consent_required', 409);
  }
  if (adapterRuntime.consented && input.nativeRunConfirmed !== true && input.reuseConsent !== true) {
    throw new InstalledAppError('Native-run confirmation is required.', 'installed_app_native_run_consent_required', 409);
  }
  if (source.runtime === 'electron') adapterRuntime = await prepareElectronAdapterRuntime(id, source);
  if (!adapterRuntime.consented) {
    adapterRuntime = source.runtime === 'tauri' ? acceptTauriDevRun(id, source) : acceptElectronDevRun(id, source);
  }
  return {
    preflight: inspected.nativeSource,
    preparation: readNativeWorkspaceStatus(id, source),
    dependencies,
    adapterRuntime,
    launch: source.runtime === 'tauri' ? tauriDevLaunchPlan(id, source) : electronDevLaunchPlan(id, source),
  };
}

export function inspectInstalledAppLocalArtifact(id: string) {
  const { app, inspected, source } = sourceForApp(id);
  const preparation = readNativeWorkspaceStatus(id, source);
  if (!preparation.prepared || !preparation.trusted || preparation.stale) {
    throw new InstalledAppError('Exact native source workspace is not trusted.', 'installed_app_native_trust_required', 409);
  }
  const dependencies = source.runtime === 'tauri' ? readTauriDependencyStatus(id, source) : readElectronDependencyStatus(id, source);
  if (!dependencies.ready) throw new InstalledAppError('Frozen native dependencies are not ready.', 'installed_app_dependency_prepare_required', 409);
  if (source.runtime === 'electron' && inspected.nativeSource?.nativeDependencies.length) {
    throw new InstalledAppError('Local packaging is blocked until native dependencies can be rebuilt for the exact Electron ABI.', 'installed_app_local_artifact_native_dependencies_unsupported', 409);
  }
  return {
    preflight: inspected.nativeSource,
    preparation,
    dependencies,
    adapterRuntime: source.runtime === 'tauri' ? readTauriAdapterRuntimeStatus(id, source) : readElectronAdapterRuntimeStatus(id, source),
    artifact: source.runtime === 'tauri' ? readTauriLocalArtifactStatus(id, source, false, app) : readElectronLocalArtifactStatus(id, source, false, app),
  };
}

export async function prepareInstalledAppLocalArtifact(id: string, input: {
  sourceHash?: unknown;
  lockHash?: unknown;
  adapterId?: unknown;
  adapterVersion?: unknown;
  localCompileConfirmed?: unknown;
}) {
  const { app, inspected, source } = sourceForApp(id);
  const dependencies = source.runtime === 'tauri' ? readTauriDependencyStatus(id, source) : readElectronDependencyStatus(id, source);
  if (!dependencies.ready || input.sourceHash !== source.sourceHash || input.lockHash !== dependencies.lockHash
    || input.adapterId !== source.adapterId || input.adapterVersion !== source.adapterVersion) {
    throw new InstalledAppError('Native source, lockfile or adapter changed before local packaging.', 'installed_app_native_source_changed', 409);
  }
  if (source.runtime === 'electron' && inspected.nativeSource?.nativeDependencies.length) {
    throw new InstalledAppError('Local packaging is blocked until native dependencies can be rebuilt for the exact Electron ABI.', 'installed_app_local_artifact_native_dependencies_unsupported', 409);
  }
  const prepared = source.runtime === 'tauri'
    ? prepareTauriLocalArtifactBuild(app, source, input.localCompileConfirmed === true)
    : await prepareElectronLocalArtifactBuild(app, source, input.localCompileConfirmed === true);
  return {
    preflight: inspected.nativeSource,
    preparation: readNativeWorkspaceStatus(id, source),
    dependencies,
    adapterRuntime: source.runtime === 'tauri' ? readTauriAdapterRuntimeStatus(id, source) : readElectronAdapterRuntimeStatus(id, source),
    ...prepared,
  };
}

export function completeInstalledAppLocalArtifact(id: string) {
  const { app, inspected, source } = sourceForApp(id);
  return {
    preflight: inspected.nativeSource,
    preparation: readNativeWorkspaceStatus(id, source),
    dependencies: source.runtime === 'tauri' ? readTauriDependencyStatus(id, source) : readElectronDependencyStatus(id, source),
    adapterRuntime: source.runtime === 'tauri' ? readTauriAdapterRuntimeStatus(id, source) : readElectronAdapterRuntimeStatus(id, source),
    artifact: source.runtime === 'tauri' ? completeTauriLocalArtifactBuild(app, source) : completeElectronLocalArtifactBuild(app, source),
  };
}

export function inspectInstalledAppNativeInstall(id: string) {
  const { app, inspected, source } = sourceForApp(id);
  return {
    preflight: inspected.nativeSource,
    artifact: source.runtime === 'tauri' ? readTauriLocalArtifactStatus(id, source, true, app) : readElectronLocalArtifactStatus(id, source, true, app),
    runtime: app.runtime ?? null,
    runtimeStale: !!app.runtime && app.runtime.sourceHash !== source.sourceHash,
  };
}

export function prepareInstalledAppNativeInstall(id: string, input: {
  sourceHash?: unknown;
  artifactHash?: unknown;
  adapterId?: unknown;
  adapterVersion?: unknown;
  localInstallConfirmed?: unknown;
}) {
  const { app, inspected, source } = sourceForApp(id);
  const artifact = source.runtime === 'tauri' ? readTauriLocalArtifactStatus(id, source, true, app) : readElectronLocalArtifactStatus(id, source, true, app);
  if (!artifact.ready || input.sourceHash !== source.sourceHash || input.artifactHash !== artifact.artifactHash
    || input.adapterId !== source.adapterId || input.adapterVersion !== source.adapterVersion) {
    throw new InstalledAppError('Verified native artifact changed before local install.', 'installed_app_native_source_changed', 409);
  }
  return {
    preflight: inspected.nativeSource,
    artifact,
    ...(source.runtime === 'tauri'
      ? prepareTauriNativeInstall(app, source, input.localInstallConfirmed === true)
      : prepareElectronNativeInstall(app, source, input.localInstallConfirmed === true)),
  };
}

export function completeInstalledAppNativeInstall(id: string) {
  const { app, inspected, source } = sourceForApp(id);
  const runtime = source.runtime === 'tauri' ? completeTauriNativeInstall(app, source) : completeElectronNativeInstall(app, source);
  const saved = saveInstalledApp({ ...app, runtime, updatedAt: new Date().toISOString() });
  return {
    preflight: inspected.nativeSource,
    artifact: source.runtime === 'tauri' ? readTauriLocalArtifactStatus(id, source, true, saved) : readElectronLocalArtifactStatus(id, source, true, saved),
    runtime: saved.runtime,
    runtimeStale: false,
    app: saved,
  };
}
