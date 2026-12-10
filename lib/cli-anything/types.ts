export type CliAnythingTrust = 'qualified' | 'review-required' | 'unsupported' | 'blocked';
export type CliAnythingLifecycleAction = 'install' | 'update' | 'repair' | 'uninstall';
export type CliAnythingOperationState =
  | 'queued'
  | 'running'
  | 'success'
  | 'error'
  | 'cancelled';

export interface CliAnythingCapabilities {
  json: 'verified' | 'partial' | 'none';
  repl: boolean;
  dryRun: boolean;
  undoRedo: boolean;
  preview: 'none' | 'bundle-v1' | 'live-v1';
}

export interface TrustedCliAnythingTool {
  id: string;
  displayName: string;
  description: string;
  category: string;
  version: string;
  sourceRevision: string;
  subdirectory: string;
  packageName: string;
  moduleName: string;
  entryPoint: string;
  skillRelativePath: string;
  requires: string;
  capabilities: CliAnythingCapabilities;
  license: string;
}

export interface CliAnythingCatalogItem {
  id: string;
  displayName: string;
  description: string;
  category: string;
  upstreamVersion: string;
  trustedVersion?: string;
  trust: CliAnythingTrust;
  trustReason?: string;
  requires?: string;
  entryPoint?: string;
  capabilities?: CliAnythingCapabilities;
  installed: boolean;
  installedVersion?: string;
  updateAvailable: boolean;
}

export interface CliAnythingCatalogSnapshot {
  items: CliAnythingCatalogItem[];
  fetchedAt: number | null;
  stale: boolean;
  source: 'cache' | 'network' | 'bundled';
  warning?: string;
}

export interface CliAnythingReceipt {
  schemaVersion: 1;
  receiptId: string;
  toolId: string;
  installedAt: string;
  version: string;
  sourceRevision: string;
  manifestSha256: string;
  strategy: 'python-venv';
  pythonVersion: string;
  packageName: string;
  packageVersion: string;
  entryPoint: string;
  entryPointRelativePath: string;
  skillRelativePath?: string;
  license: string;
  verification: string[];
}

export interface CliAnythingInstallPlan {
  planId: string;
  toolId: string;
  action: CliAnythingLifecycleAction;
  displayName: string;
  targetVersion: string;
  sourceRevision: string;
  requires: string;
  warnings: string[];
  createdAt: number;
  expiresAt: number;
}

export interface CliAnythingOperation {
  id: string;
  planId: string;
  toolId: string;
  action: CliAnythingLifecycleAction;
  state: CliAnythingOperationState;
  phase: string;
  progress: number;
  message: string;
  output: string[];
  createdAt: number;
  updatedAt: number;
  error?: string;
  code?: string;
}

export interface CliAnythingInstalledTool {
  id: string;
  displayName: string;
  version: string;
  entryPoint: string;
  skillName?: string;
  installedAt: string;
  ready: boolean;
  error?: string;
}
