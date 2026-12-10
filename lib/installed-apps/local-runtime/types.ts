import type { InstalledAppOrigin } from '../types';

export type LocalRuntimeKind = 'electron' | 'tauri';

export interface NativeSourceFile {
  path: string;
  size: number;
  sha256: string;
}

export interface NativeSourceManifest {
  version: 1;
  runtime: LocalRuntimeKind;
  adapterId: 'cortex-electron-v1' | 'cortex-tauri-v1';
  adapterVersion: string;
  projectRoot: string;
  entry: string;
  sourceHash: string;
  fileCount: number;
  totalBytes: number;
  excludedCount: number;
  files: NativeSourceFile[];
  packageJson: Record<string, unknown> | null;
}

export interface LocalRuntimePreflightCheck {
  id: string;
  state: 'pass' | 'warning' | 'fail';
  label: string;
  detail: string;
}

export interface LocalRuntimeSourceInspection {
  runtime: LocalRuntimeKind;
  adapterId: 'cortex-electron-v1' | 'cortex-tauri-v1';
  adapterVersion: string;
  sourceHash: string;
  fileCount: number;
  totalBytes: number;
  excludedCount: number;
  lockfiles: string[];
  packageManager: string;
  commands: { build: string; run: string };
  scripts: string[];
  lifecycleScripts: string[];
  nativeDependencies: string[];
  trustClass: InstalledAppOrigin;
  buildEligible: boolean;
  checks: LocalRuntimePreflightCheck[];
}

export interface LocalRuntimePreparationStatus {
  prepared: boolean;
  trusted: boolean;
  stale: boolean;
  sourceHash: string;
  adapterId: 'cortex-electron-v1' | 'cortex-tauri-v1';
  adapterVersion: string;
  fileCount: number;
  totalBytes: number;
  acceptedAt?: string;
  preparedAt?: string;
}

export interface LocalRuntimeDependencyStatus {
  ready: boolean;
  sourceHash: string;
  lockHash: string;
  adapterId: 'cortex-electron-v1';
  adapterVersion: string;
  bunVersion?: string;
  installedAt?: string;
  logTail?: string[];
}

export interface LocalTauriDependencyStatus {
  ready: boolean;
  sourceHash: string;
  lockHash: string;
  adapterId: 'cortex-tauri-v1';
  adapterVersion: string;
  bunVersion?: string;
  cargoVersion?: string;
  rustcVersion?: string;
  installedAt?: string;
  logTail?: string[];
}

export interface LocalElectronAdapterRuntimeStatus {
  ready: boolean;
  consented: boolean;
  sourceHash: string;
  lockHash: string;
  adapterId: 'cortex-electron-v1';
  adapterVersion: string;
  electronVersion: string;
  platform: NodeJS.Platform;
  architecture: string;
  binaryHash?: string;
  preparedAt?: string;
  consentedAt?: string;
}

export interface LocalElectronLaunchPlan {
  runtime: 'electron' | 'tauri';
  packageManager: string;
  script: 'cortex:run';
  executable: string;
  args: string[];
  cwd: string;
  logFile: string;
  env: NodeJS.ProcessEnv;
  sourceHash: string;
  lockHash: string;
  binaryHash: string;
}

export interface LocalTauriAdapterRuntimeStatus {
  ready: boolean;
  consented: boolean;
  sourceHash: string;
  lockHash: string;
  adapterId: 'cortex-tauri-v1';
  adapterVersion: string;
  cargoVersion: string;
  rustcVersion: string;
  platform: NodeJS.Platform;
  architecture: string;
  binaryHash?: string;
  artifactHash?: string;
  preparedAt?: string;
  consentedAt?: string;
}

export interface LocalElectronDevRunStatus {
  state: 'stopped' | 'starting' | 'running' | 'failed';
  running: boolean;
  sourceHash?: string;
  binaryHash?: string;
  runId?: string;
  pid?: number;
  startedAt?: string;
  exitedAt?: string;
  exitCode?: number | null;
  signal?: string | null;
  message?: string;
  logBytes?: number;
  logTruncated?: boolean;
  logUpdatedAt?: string;
  reused?: boolean;
}

export interface LocalElectronDevDiagnostics extends LocalElectronDevRunStatus {
  log: string;
  capturedAt: string;
}

export interface LocalElectronArtifactStatus {
  ready: boolean;
  sourceHash: string;
  lockHash: string;
  adapterId: 'cortex-electron-v1';
  adapterVersion: string;
  platform: NodeJS.Platform;
  architecture: string;
  bundleId?: string;
  productName?: string;
  artifactHash?: string;
  fileCount?: number;
  totalBytes?: number;
  signature?: 'adhoc' | 'unsigned';
  builtAt?: string;
}

export interface LocalTauriArtifactStatus {
  ready: boolean;
  sourceHash: string;
  lockHash: string;
  adapterId: 'cortex-tauri-v1';
  adapterVersion: string;
  platform: NodeJS.Platform;
  architecture: string;
  bundleId?: string;
  productName?: string;
  artifactHash?: string;
  binaryHash?: string;
  fileCount?: number;
  totalBytes?: number;
  signature?: 'adhoc';
  builtAt?: string;
}

export type LocalNativeArtifactStatus = LocalElectronArtifactStatus | LocalTauriArtifactStatus;

export interface LocalElectronArtifactBuildPlan {
  version: 1;
  runtime: 'electron';
  appId: string;
  title: string;
  storageOwnerName: string;
  icon: { background: string; accent: string; glyph: string; symbol?: string };
  sourceHash: string;
  /** Name and icon the bundle is built for (artifact-identity.ts). */
  identityHash: string;
  lockHash: string;
  binaryHash: string;
  adapterId: 'cortex-electron-v1';
  adapterVersion: string;
  platform: 'darwin' | 'win32';
  architecture: string;
  bundleId: string;
  sourceRoot: string;
  revisionRoot: string;
  runtimeBundle: string;
  artifactRoot: string;
  receiptFile: string;
  bunExecutable: string;
  packageManager: string;
  buildScript: 'cortex:build';
  env: NodeJS.ProcessEnv;
  files: NativeSourceFile[];
}

export interface LocalElectronInstallPlan {
  version: 1;
  runtime: 'electron';
  appId: string;
  title: string;
  sourceHash: string;
  lockHash: string;
  binaryHash: string;
  artifactHash: string;
  adapterId: 'cortex-electron-v1';
  adapterVersion: string;
  platform: 'darwin' | 'win32';
  architecture: string;
  bundleId: string;
  productName: string;
  artifactBundle: string;
  executableRelative: string;
  installReceiptFile: string;
}

export interface LocalTauriArtifactBuildPlan {
  version: 1;
  runtime: 'tauri';
  appId: string;
  title: string;
  icon: { background: string; accent: string; glyph: string; symbol?: string };
  sourceHash: string;
  /** Name and icon the bundle is built for (artifact-identity.ts). */
  identityHash: string;
  lockHash: string;
  adapterId: 'cortex-tauri-v1';
  adapterVersion: string;
  platform: 'darwin';
  architecture: string;
  bundleId: string;
  productName: string;
  sourceRoot: string;
  revisionRoot: string;
  targetRoot: string;
  artifactRoot: string;
  receiptFile: string;
  bunExecutable: string;
  packageManager: string;
  buildScript: 'cortex:build';
  cliScript: string;
  cargoExecutable: string;
  rustcExecutable: string;
  env: NodeJS.ProcessEnv;
  frontendRoot: string;
  defaultWindow: boolean;
}

export interface LocalTauriInstallPlan {
  version: 1;
  runtime: 'tauri';
  appId: string;
  title: string;
  sourceHash: string;
  lockHash: string;
  binaryHash: string;
  artifactHash: string;
  adapterId: 'cortex-tauri-v1';
  adapterVersion: string;
  platform: 'darwin';
  architecture: string;
  bundleId: string;
  productName: string;
  artifactBundle: string;
  executableRelative: string;
  installReceiptFile: string;
}

export type LocalNativeInstallPlan = LocalElectronInstallPlan | LocalTauriInstallPlan;
