import path from 'node:path';
import { listInstalledApps } from './store';
import type { InstalledAppRecord } from './types';
import { relatedInstalledApps, suggestedInstalledAppUpdate } from './versioning';
import { publicMiniAppProjectSummary } from './project-detector';
import { createNativeSourceManifest } from './local-runtime/project-source';
import { readNativeWorkspaceStatus } from './local-runtime/workspace';
import { readElectronDependencyStatus } from './local-runtime/dependencies';
import { readTauriDependencyStatus } from './local-runtime/tauri-dependencies';
import { readElectronLocalArtifactStatus } from './local-runtime/artifact';
import { readTauriLocalArtifactStatus } from './local-runtime/tauri-artifact';
import type { inspectInstalledAppSource } from './service';

type InspectedSource = ReturnType<typeof inspectInstalledAppSource>;

function identityOf(app: InstalledAppRecord | null | undefined) {
  return app ? { title: app.title, icon: app.icon } : null;
}

export function installedAppInspectionPayload(inspected: InspectedSource) {
  const apps = listInstalledApps();
  const existing = apps.find((app) => app.source.provider === inspected.source.provider
    && app.source.sessionId === inspected.source.sessionId
    && app.source.path === inspected.source.path);
  const related = relatedInstalledApps(apps, inspected.source);
  const suggested = existing ? null : suggestedInstalledAppUpdate(related, {
    title: inspected.snapshot.title,
    path: inspected.source.path,
  });
  const nativeRuntime = inspected.nativeSource?.runtime;
  const runtimeSource = existing && (nativeRuntime === 'electron' || nativeRuntime === 'tauri')
    ? createNativeSourceManifest(inspected.project, nativeRuntime) : null;
  const runtimePreparation = existing && runtimeSource ? readNativeWorkspaceStatus(existing.id, runtimeSource) : null;
  const runtimeDependencies = existing && runtimeSource && runtimePreparation?.prepared && !runtimePreparation.stale
    ? runtimeSource.runtime === 'electron'
      ? readElectronDependencyStatus(existing.id, runtimeSource)
      : readTauriDependencyStatus(existing.id, runtimeSource)
    : null;
  const localArtifact = existing && runtimeSource && runtimeDependencies?.ready
    ? runtimeSource.runtime === 'electron'
      ? readElectronLocalArtifactStatus(existing.id, runtimeSource, false, existing)
      : readTauriLocalArtifactStatus(existing.id, runtimeSource, false, existing)
    : null;
  return {
    title: inspected.snapshot.title,
    origin: inspected.source.origin,
    externalOrigins: inspected.snapshot.externalOrigins,
    snapshotHash: inspected.snapshot.hash,
    evidence: inspected.evidence,
    sourcePath: inspected.source.path,
    location: inspected.location,
    project: publicMiniAppProjectSummary(inspected.project),
    runtimeDecision: inspected.runtimeDecision,
    nativeSource: inspected.nativeSource,
    runtimePreparation,
    runtimeDependencies,
    localArtifact,
    nativeRuntime: existing?.runtime ?? null,
    snapshot: {
      mode: inspected.snapshot.projectFiles?.length ? 'hosted-project' as const : 'legacy-html' as const,
      fileCount: inspected.snapshot.projectFiles?.length || (1 + inspected.snapshot.assets.length),
      totalBytes: Buffer.byteLength(inspected.snapshot.html)
        + inspected.snapshot.assets.reduce((sum, asset) => sum + asset.bytes.length, 0)
        + (inspected.snapshot.projectFiles ?? []).reduce((sum, file) => sum + file.bytes.length, 0),
    },
    llmIntegration: inspected.llmIntegration,
    installedAppId: existing?.id ?? null,
    /** The name and icon already chosen, for the app this install would update. */
    savedIdentity: identityOf(existing ?? suggested),
    updateAvailable: !!existing && existing.sourceHash !== inspected.snapshot.hash,
    suggestedUpdateAppId: suggested?.id ?? null,
    relatedApps: related.map((app) => ({
      id: app.id,
      title: app.title,
      icon: app.icon,
      sourceName: path.basename(app.source.path),
      revision: app.revision,
      updatedAt: app.updatedAt,
    })),
  };
}
