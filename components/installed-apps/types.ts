import type { MiniAppRemovalPlan } from '@/lib/builder/mini-app-removal';
import type { EngineKind } from '@/lib/engines/types';
import type { InstalledAppIcon, InstalledAppPermissionLevel, InstalledAppPrivilegedAction, InstalledAppRecord } from '@/lib/installed-apps/types';
import type { PublicMiniAppProjectSummary } from '@/lib/installed-apps/project-detector';
import type { MiniAppRuntimeDecision } from '@/lib/installed-apps/runtime-decision';
import type { LocalElectronAdapterRuntimeStatus, LocalElectronDevDiagnostics, LocalElectronDevRunStatus, LocalNativeArtifactStatus, LocalRuntimeDependencyStatus, LocalRuntimePreparationStatus, LocalRuntimeSourceInspection, LocalTauriAdapterRuntimeStatus, LocalTauriDependencyStatus } from '@/lib/installed-apps/local-runtime/types';

export type InstalledAppListItem = InstalledAppRecord & { sourceConversationAvailable: boolean };

export interface InstalledAppSourceContextValue {
  provider: EngineKind;
  slug: string;
  sessionId: string;
}

export interface InstalledAppInspection {
  title: string;
  origin: 'authored' | 'downloaded';
  externalOrigins: string[];
  snapshotHash: string;
  evidence: string;
  sourcePath: string;
  location: { projectRoot: string; inProject: boolean; inHome: boolean; requiresProjectCopy: boolean };
  project: PublicMiniAppProjectSummary;
  runtimeDecision: MiniAppRuntimeDecision;
  nativeSource?: LocalRuntimeSourceInspection | null;
  runtimePreparation?: LocalRuntimePreparationStatus | null;
  runtimeDependencies?: LocalRuntimeDependencyStatus | LocalTauriDependencyStatus | null;
  localArtifact?: LocalNativeArtifactStatus | null;
  nativeRuntime?: InstalledAppRecord['runtime'] | null;
  snapshot: { mode: 'legacy-html' | 'hosted-project'; fileCount: number; totalBytes: number };
  llmIntegration: { usesCortexBridge: boolean; requestsDirectCredentials: boolean; callsDirectModelEndpoint: boolean; manualCredentialFallback: boolean; usesCortexNotifications: boolean; usesBrowserNotifications: boolean; directLlmBlocked: boolean; notificationBlocked: boolean; blocked: boolean };
  installedAppId?: string | null;
  updateAvailable?: boolean;
  suggestedUpdateAppId?: string | null;
  savedIdentity: Pick<InstalledAppRecord, 'title' | 'icon'> | null;
  relatedApps: Array<{ id: string; title: string; icon: InstalledAppRecord['icon']; sourceName: string; revision: number; updatedAt: string }>;
}

/** What Cortex is running for one installed app right now. */
export interface InstalledAppRunState {
  id: string;
  icon: InstalledAppIcon;
  native: 'electron' | 'tauri' | null;
  /** Open app windows (hosted apps). */
  windows: number;
  background: boolean;
  /** The installed native app's process, however it was started. */
  nativeRunning: boolean;
  dev: LocalElectronDevRunStatus;
}

/** Sent by the desktop app after a chat agent used a mini_app_* tool. */
export interface MiniAppAgentEvent {
  type: 'changed' | 'removed' | 'open-builder' | 'approval';
  /** The app folder Builder should show, for 'open-builder' and 'approval'. */
  path: string | null;
  /** For 'approval': the card of this provider session appeared or was answered. */
  sessionId: string | null;
  pending: boolean;
  /** The deleted app's HTML entry, for 'removed'. */
  entry: string | null;
}

export interface InstalledAppsBridge {
  onAgentEvent?(callback: (event: MiniAppAgentEvent) => void): () => void;
  runStates(): Promise<{ apps: InstalledAppRunState[] }>;
  closeRuns(id: string): Promise<{ apps: InstalledAppRunState[] }>;
  /** What deleting a mini app would do; `key` is its key in the apps list. */
  removalPlan(key: string): Promise<MiniAppRemovalPlan>;
  /** Uninstalls the app, moves a folder it owns to the Trash and forgets it. */
  deleteApp(key: string): Promise<{ plan: MiniAppRemovalPlan }>;
  list(): Promise<{ apps: InstalledAppListItem[] }>;
  inspect(input: InstalledAppSourceContextValue & { path: string }): Promise<InstalledAppInspection>;
  resolveProject(input: InstalledAppSourceContextValue): Promise<{
    project: { path: string; source: InstalledAppSourceContextValue; inspection: InstalledAppInspection } | null;
  }>;
  install(input: InstalledAppSourceContextValue & { path: string; title: string; icon: InstalledAppIcon; updateAppId?: string }): Promise<{ app?: InstalledAppRecord; cancelled: boolean }>;
  generateIcon(input: InstalledAppSourceContextValue & { path: string; title: string }): Promise<{ icon: InstalledAppIcon; selection: { provider: EngineKind; model: string; reasoning: string } }>;
  open(id: string): Promise<{ open: boolean }>;
  openSourceConversation(id: string): Promise<{ opened: true }>;
  update(id: string): Promise<{ app: InstalledAppRecord }>;
  checkUpdate(id: string): Promise<{ updateAvailable: boolean; currentHash: string; sourceHash: string }>;
  setGrant(input: { id: string; level: InstalledAppPermissionLevel; noPromptActions?: InstalledAppPrivilegedAction[] }): Promise<{ app?: InstalledAppRecord; cancelled: boolean }>;
  uninstall(input: { id: string; keepAudit?: boolean }): Promise<{ app?: InstalledAppRecord; cancelled: boolean }>;
  prepareRuntime(id: string, options?: NativeSetupRequestOptions): Promise<{ preflight?: LocalRuntimeSourceInspection; preparation?: LocalRuntimePreparationStatus; reused?: boolean; cancelled: boolean }>;
  prepareDependencies(id: string, options?: NativeSetupRequestOptions): Promise<{ dependencies?: LocalRuntimeDependencyStatus | LocalTauriDependencyStatus; cancelled: boolean; userCancelled?: boolean }>;
  devStatus(id: string): Promise<LocalElectronDevRunStatus>;
  devDiagnostics(id: string): Promise<LocalElectronDevDiagnostics>;
  startDev(id: string, options?: NativeSetupRequestOptions): Promise<{ adapterRuntime?: LocalElectronAdapterRuntimeStatus | LocalTauriAdapterRuntimeStatus; status: LocalElectronDevRunStatus; cancelled: boolean }>;
  restartDev(id: string, options?: NativeSetupRequestOptions): Promise<{ adapterRuntime?: LocalElectronAdapterRuntimeStatus | LocalTauriAdapterRuntimeStatus; status: LocalElectronDevRunStatus; cancelled: boolean }>;
  stopDev(id: string): Promise<{ status: LocalElectronDevRunStatus; cancelled: boolean }>;
  artifactStatus(id: string): Promise<{ artifact: LocalNativeArtifactStatus }>;
  buildLocalArtifact(id: string, options?: NativeSetupRequestOptions): Promise<{ artifact: LocalNativeArtifactStatus; cancelled: boolean; userCancelled?: boolean; reused?: boolean }>;
  nativeInstallStatus(id: string): Promise<{ artifact: LocalNativeArtifactStatus; runtime: InstalledAppRecord['runtime'] | null; runtimeStale: boolean }>;
  installNative(id: string, options?: NativeSetupRequestOptions): Promise<{ artifact: LocalNativeArtifactStatus; runtime: InstalledAppRecord['runtime']; app?: InstalledAppRecord; cancelled: boolean; reused?: boolean; spotlightIndexed?: boolean }>;
  /** The native step running now for this app, with its recent output. */
  nativeProgress(id: string): Promise<{ progress: NativeStepProgress | null }>;
  /** Cancels the running dependency install or build. */
  nativeCancel(id: string): Promise<{ cancelled: boolean }>;
}

/** Only a locale code and the chained-run flag cross to the main process. */
export interface NativeSetupRequestOptions {
  locale?: string;
  chain?: boolean;
}

export interface NativeStepProgress {
  step: string;
  startedAt: string;
  lines: string[];
  cancelled: boolean;
}
